/** v68 "Repetir": cadência do Fixo e do Parcelado — Semanal para todas as
 *  semanas; Mensal para todos os meses; Bimestral para todos os bimestres;
 *  Trimestral, Semestral e Anual.
 *  v90: movido de app/lancamento.tsx para cá — é lógica pura usada por 3 telas
 *  (lancamento, plano, recorrencia-alterar) e pelo save do lançamento. */
export type Repeat = 'SEMANAL' | 'MENSAL' | 'BIMESTRAL' | 'TRIMESTRAL' | 'SEMESTRAL' | 'ANUAL';

/** v68: mapa Repetir → cadência do banco (step_days para semanal;
 *  step_months para as demais). */
export function repeatToStep(r: Repeat): { stepMonths: number; stepDays: number | null } {
  if (r === 'SEMANAL') return { stepMonths: 1, stepDays: 7 };
  const months: Record<Exclude<Repeat, 'SEMANAL'>, number> = {
    MENSAL: 1, BIMESTRAL: 2, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12,
  };
  return { stepMonths: months[r], stepDays: null };
}

export function repeatFromStep(stepMonths: number | null | undefined, stepDays: number | null | undefined): Repeat {
  if (stepDays && stepDays > 0) return 'SEMANAL';
  const repeats: Record<number, Repeat> = {
    1: 'MENSAL',
    2: 'BIMESTRAL',
    3: 'TRIMESTRAL',
    6: 'SEMESTRAL',
    12: 'ANUAL',
  };
  return repeats[stepMonths ?? 1] ?? 'MENSAL';
}
