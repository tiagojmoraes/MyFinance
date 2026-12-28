/**
 * Simulação da Programação de Compra — cálculo puro, sem gravar nada.
 *
 * A base vem do livro real: para cada mês, `deltaCents` é o movimento do
 * saldo previsto antes da hierarquia (balanceBefore − opening), o restante
 * do orçamento e a poupança mensal já existentes. A simulação encadeia o
 * fechamento mês a mês igual ao livro (Orçamento → Prioridade → Necessário
 * → Desejo → Poupança mensal), só trocando em memória a classificação dos
 * itens e as alavancas do cenário. Nada aqui escreve no banco.
 */
import { cascadeWishlist } from './monthLedger';
import type { WishlistClass } from '../services/WishlistService';

export interface SimulacaoItem {
  id: string;
  description: string;
  /** Falta para reservar (valor − já reservado), em centavos. */
  faltaCents: number;
  targetCents: number;
  classificacao: WishlistClass;
  /** Mês em que entra na fila ('YYYY-MM'); null = já está. */
  startMonth: string | null;
  pronto: boolean;
}

export interface SimulacaoBaseMes {
  month: string;
  deltaCents: number;
  budgetRemainingCents: number;
  savingsMonthlyCents: number;
}

export interface SimulacaoOpcoes {
  /** Classificação simulada por item (ausente = a real). */
  classes?: Record<string, WishlistClass>;
  /** Item hipotético que entra na fila no mês indicado. */
  itemNovo?: { faltaCents: number; classificacao: WishlistClass; entryMonth: string } | null;
  /** Gasto extra único, abatido do saldo do mês indicado. */
  gastoExtra?: { cents: number; month: string } | null;
  /** Orçamento maior: soma ao restante a partir do mês indicado. */
  orcamentoExtra?: { cents: number; fromMonth: string } | null;
  /** Poupança mensal extra a partir do mês indicado. */
  poupancaExtra?: { cents: number; fromMonth: string } | null;
}

export interface SimulacaoMes {
  month: string;
  /** Sobra depois do orçamento disponível para a Programação no mês. */
  capacidadeCents: number;
  porClasse: Record<WishlistClass, number>;
  alocadoCents: number;
  /** Sobra livre depois de Programação e poupança mensal do mês. */
  livreCents: number;
}

export interface SimulacaoResultado {
  meses: SimulacaoMes[];
  /** Mês em que cada item fica pronto (null = não fecha no horizonte). */
  prontoEm: Record<string, string | null>;
  /** Mês em que a lista inteira fica pronta (null = não fecha). */
  listaProntaEm: string | null;
  totalFaltaCents: number;
  /** Sobra livre no mês em que a lista fecha. */
  sobraFinalCents: number | null;
}

export function simularProgramacao(
  base: SimulacaoBaseMes[],
  openingPrevCents: number,
  closingActive: boolean,
  itens: SimulacaoItem[],
  opcoes: SimulacaoOpcoes,
): SimulacaoResultado {
  const startMonth = base[0]?.month ?? '';
  const fila = itens
    .filter((i) => !i.pronto && i.faltaCents > 0)
    .map((i) => ({
      id: i.id,
      classificacao: opcoes.classes?.[i.id] ?? i.classificacao,
      falta: i.faltaCents,
      entryMonth: i.startMonth && i.startMonth > startMonth ? i.startMonth : startMonth,
    }));
  if (opcoes.itemNovo && opcoes.itemNovo.faltaCents > 0) {
    fila.push({
      id: '__item_novo__',
      classificacao: opcoes.itemNovo.classificacao,
      falta: opcoes.itemNovo.faltaCents,
      entryMonth: opcoes.itemNovo.entryMonth,
    });
  }
  const totalFaltaCents = fila.reduce((s, i) => s + i.falta, 0);
  const prontoEm: Record<string, string | null> = {};
  for (const i of itens) prontoEm[i.id] = i.pronto ? startMonth : null;
  if (opcoes.itemNovo) prontoEm.__item_novo__ = null;

  const meses: SimulacaoMes[] = [];
  let opening = openingPrevCents;
  let listaProntaEm: string | null = totalFaltaCents === 0 ? startMonth : null;
  let sobraFinalCents: number | null = null;

  for (const b of base) {
    const gasto = opcoes.gastoExtra && opcoes.gastoExtra.month === b.month
      ? opcoes.gastoExtra.cents : 0;
    const balancePrev = opening + b.deltaCents - gasto;
    const orcExtra = opcoes.orcamentoExtra && b.month >= opcoes.orcamentoExtra.fromMonth
      ? opcoes.orcamentoExtra.cents : 0;
    const budgetRemaining = Math.max(0, b.budgetRemainingCents) + orcExtra;
    const capacidade = Math.max(0, balancePrev - budgetRemaining);

    const ativos = fila.filter((i) => i.falta > 0 && b.month >= i.entryMonth);
    const cascade = cascadeWishlist(
      ativos.map((i) => ({ itemId: i.id, classificacao: i.classificacao, faltaInicioCents: i.falta })),
      capacidade,
    );
    const porClasse: Record<WishlistClass, number> = { PRIORIDADE: 0, NECESSARIO: 0, DESEJO: 0 };
    let alocado = 0;
    for (const r of cascade) {
      porClasse[r.classificacao] += r.coveredCents;
      alocado += r.coveredCents;
      const item = fila.find((i) => i.id === r.itemId);
      if (item) {
        item.falta = r.shortageEndCents;
        if (item.falta === 0 && prontoEm[item.id] == null) prontoEm[item.id] = b.month;
      }
    }

    const poupExtra = opcoes.poupancaExtra && b.month >= opcoes.poupancaExtra.fromMonth
      ? opcoes.poupancaExtra.cents : 0;
    const poupancaMensal = Math.max(0, b.savingsMonthlyCents) + poupExtra;
    const livre = balancePrev - budgetRemaining - alocado - poupancaMensal;
    meses.push({
      month: b.month,
      capacidadeCents: capacidade,
      porClasse,
      alocadoCents: alocado,
      livreCents: livre,
    });

    if (listaProntaEm == null && fila.every((i) => i.falta === 0)) {
      listaProntaEm = b.month;
      sobraFinalCents = livre;
      break;
    }
    // Fechamento do mês ativo varre a sobra positiva para a poupança:
    // ela não carrega para o mês seguinte.
    opening = closingActive && livre > 0 ? 0 : livre;
  }

  return { meses, prontoEm, listaProntaEm, totalFaltaCents, sobraFinalCents };
}
