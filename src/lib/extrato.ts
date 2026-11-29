/**
 * v34 — MONTAGEM PURA DO EXTRATO (projeção é lógica; efetivação é escrita).
 *
 * A tela do Fluxo precisava de um saldo por dia que nascia de 5 agregações
 * sobre o HISTÓRICO INTEIRO (BalanceService.getDailyBalancesDual). Aqui a
 * mesma conta é feita em cima de:
 *   · abertura do mês (1 número, vindo do livro-razão ou de 1 agregação);
 *   · variação de CADA dia do mês (≤ 31 entradas por visão).
 *
 * A regra é idêntica à do BalanceService, só que acumulada em JS:
 *   efetivado(d) = abertura_efet + Σ iniciais com âncora no dia + Σ CONFIRMED até d
 *   previsto(d)  = efetivado(d) + Σ pendências até d
 * onde "pendências" = PENDING em conta, transferência PENDING, parcela em
 * aberto e fatura não quitada.
 *
 * Este módulo NÃO lê banco: recebe os deltas já agregados (StatementService)
 * e devolve os mapas dia→centavos. Assim a conta fica testável sem SQLite e
 * o mesmo código serve ao card do extrato (v35).
 */

/** Variação por dia, dentro do mês visto. */
export interface ExtratoDeltas {
  /** Movimentos CONFIRMED do dia (sinal: crédito +, débito −). */
  efetivado: Record<string, number>;
  /** Pendências do dia (PENDING em conta, transferência, parcela, fatura). */
  previsto: Record<string, number>;
}

export interface ExtratoInput {
  /** 'YYYY-MM' do mês visto. */
  month: string;
  /** Último dia do mês (28..31). */
  lastDay: number;
  /** Saldo acumulado antes do dia 1 (efetivado). */
  openingEfetivado: number;
  /** Saldo acumulado antes do dia 1 + pendências anteriores (previsto). */
  openingPrevisto: number;
  /** Saldo inicial de contas cuja âncora cai DENTRO do mês, por dia. */
  initialByDay?: Record<string, number>;
  deltas: ExtratoDeltas;
}

export interface ExtratoDual {
  efetivado: Record<string, number>;
  previsto: Record<string, number>;
  openingEfetivado: number;
  openingPrevisto: number;
}

/** Acumula abertura + deltas do mês. Mesma fórmula do BalanceService. */
export function buildExtrato(input: ExtratoInput): ExtratoDual {
  const { month, lastDay } = input;
  const initialByDay = input.initialByDay ?? {};
  let running = input.openingEfetivado;
  // carry = o que já estava pendente antes do dia 1
  let carry = input.openingPrevisto - input.openingEfetivado;
  const efetivado: Record<string, number> = {};
  const previsto: Record<string, number> = {};
  for (let day = 1; day <= lastDay; day++) {
    const ymd = `${month}-${String(day).padStart(2, '0')}`;
    running += initialByDay[ymd] ?? 0;
    running += input.deltas.efetivado[ymd] ?? 0;
    carry += input.deltas.previsto[ymd] ?? 0;
    efetivado[ymd] = running;
    previsto[ymd] = running + carry;
  }
  return {
    efetivado,
    previsto,
    openingEfetivado: input.openingEfetivado,
    openingPrevisto: input.openingPrevisto,
  };
}

/**
 * v34 — conferência de PARIDADE entre dois extratos.
 *
 * A abertura pode diferir de propósito (o livro-razão guarda o saldo LÍQUIDO
 * do mês anterior, o extrato bruto guarda o BRUTO) — a tela re-baseia os dias
 * pelo delta da abertura (`app/fluxo.tsx`), então o que precisa bater é a
 * SÉRIE A PARTIR DA ABERTURA. Devolve as divergências (vazio = idêntico).
 */
export function diffExtrato(
  a: { efetivado: Record<string, number>; previsto: Record<string, number>; openingEfetivado?: number; openingPrevisto?: number },
  b: { efetivado: Record<string, number>; previsto: Record<string, number>; openingEfetivado?: number; openingPrevisto?: number },
  limit = 20
): string[] {
  const out: string[] = [];
  const aOpenEfet = a.openingEfetivado ?? 0;
  const bOpenEfet = b.openingEfetivado ?? 0;
  const aOpenPrev = a.openingPrevisto ?? 0;
  const bOpenPrev = b.openingPrevisto ?? 0;
  const days = Array.from(
    new Set([...Object.keys(a.efetivado), ...Object.keys(b.efetivado)])
  ).sort();
  for (const d of days) {
    const aEfet = (a.efetivado[d] ?? 0) - aOpenEfet;
    const bEfet = (b.efetivado[d] ?? 0) - bOpenEfet;
    const aPrev = (a.previsto[d] ?? 0) - aOpenPrev;
    const bPrev = (b.previsto[d] ?? 0) - bOpenPrev;
    if (aEfet !== bEfet) out.push(`${d} efetivado ${aEfet} != ${bEfet}`);
    if (aPrev !== bPrev) out.push(`${d} previsto ${aPrev} != ${bPrev}`);
    if (out.length >= limit) {
      out.push('… (mais divergências)');
      break;
    }
  }
  return out;
}
